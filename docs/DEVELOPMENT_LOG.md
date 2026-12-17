# docs/DEVELOPMENT_LOG.md — IPL Mock Auction

> Updated after every meaningful implementation milestone. Read this file first when resuming work in a new session.

---

## Current Status

**Active Phase:** Phase 1 — Project Scaffolding and Infrastructure
**Current Milestone:** Phase 0 complete. Phase 1 in progress.
**Date Last Updated:** 2026-10-14

---

## Confirmed Decisions

| # | Decision | Outcome |
|---|---|---|
| ADR-002 | Cloudflare free tier for Durable Objects | ✅ Free tier IS available. Paid plan only needed at growth scale. |
| ADR-011 | Player data source | ✅ Use `datas/ipl-players-dataset.csv` (182 players, 53 columns) |
| ADR-012 | Budget constraint | ✅ Strict ₹0/month. No paid services without explicit approval. |
| ADR-013 | Art direction & visual identity | ✅ Sports broadcast style (WCC3/EA Sports inspired) + Hybrid Archetype System |

---

## Completed Work

### Phase 0 — Research and Planning (2026-10-14)

**Workspace Inspection:**
- Workspace `C:\Users\yoges\Desktop\Projects\bidxi` was completely empty at the start of this session. No existing code to preserve.

**Research Completed:**
- Read official Discord Activities overview: https://docs.discord.com/developers/activities/overview
- Read official "Build Your First Activity" guide: https://docs.discord.com/developers/activities/building-an-activity
- Inspected `discord/embedded-app-sdk-examples` repository (verified structure via GitHub API).
- Confirmed `discord-activity-starter` is the appropriate TypeScript starter.
- Confirmed `discord-activity-starter` uses pnpm workspaces with `packages/client` (React + Vite) and `packages/server` (TypeScript).
- Confirmed the official tutorial repo `discord/getting-started-activity` is vanilla JS — we prefer the TypeScript starter.
- Researched Cloudflare Workers free-tier limits (verified: 100K requests/day, 13K GB-s/day).
- Researched Cloudflare Durable Objects limits (verified: **free tier IS available** — 100K DO requests/day, 400K GB-s/day. Paid plan only needed beyond hobby scale).
- Confirmed DO WebSocket Hibernation API is the correct approach (`ctx.acceptWebSocket()`).
- Confirmed DO Alarm API is correct for server-side timers.
- Confirmed Cloudflare KV is appropriate for permanent squad storage.

**Files Created:**
- `AGENTS.md` — persistent agent instructions
- `PROJECT_SPEC.md` — canonical product specification
- `docs/ARCHITECTURE.md` — system architecture documentation
- `docs/BUILD_PLAN.md` — phased implementation plan
- `docs/TECHNICAL_NOTES.md` — SDK patterns and verified setup guidance
- `docs/DECISIONS.md` — 10 Architecture Decision Records
- `docs/DEVELOPMENT_LOG.md` — this file

**Tests Run:** None (Phase 0 is documentation-only).

**Build Verified:** N/A (no code exists yet).

---

## Known Issues

- None at this stage (no code has been written).

---

## CSV Dataset Analysis

- Source: `datas/ipl-players-dataset.csv`
- Records: 182 rows, 53 columns
- Roles breakdown: 65 Batting, 59 All rounder, 58 Bowling
- Countries: IND (118), WI (14), AUS (14), SA (11), NZ (9), ENG (8), SL (5), AFG (2), BAN (1)
- Teams: 10 franchises represented (MI: 21, KKR: 20, SRH: 19, PK: 19, RR: 18, GT: 18, CSK: 18, DC: 17, LSG: 17, RCB: 15)
- Data Quality: 0 duplicate player names; 0 empty player names/roles/countries/teams/ages/sold prices; missing batting stats for pure bowlers and missing bowling stats for pure batters are expected and handled cleanly.

---

## Active Tasks & Completed Milestones

### Player Data Pipeline & Canonical Schema (Completed)
- Canonical Types: [player.ts](file:///C:/Users/yoges/Desktop/Projects/bidxi/packages/shared/src/types/player.ts)
- Reproducible Importer: [import-ipl-players.ts](file:///C:/Users/yoges/Desktop/Projects/bidxi/scripts/import-ipl-players.ts)
- Output Dataset: [players.json](file:///C:/Users/yoges/Desktop/Projects/bidxi/packages/shared/src/data/players.json) (182 players, 0 duplicates)
- Validation Test Suite: [players.test.ts](file:///C:/Users/yoges/Desktop/Projects/bidxi/packages/shared/src/data/players.test.ts) (7 tests passed)

### Phase 1 Verification & Correction Pass (Completed & Verified)
- Cloudflare Free Tier limits corrected in documentation: 100K requests/day, 13,000 GB-s/day compute, SQLite storage, hard limit failure behavior documented.
- Auction reserve price tiers explicitly documented as custom mock-auction rules (20L, 50L, 100L, 150L, 200L) rather than official IPL rules.
- Player rating audit: removed any non-deterministic variance (`Math.random`), documented fielding as game-balancing estimate, verified role balance and tailender/non-bowler edge cases.
- Data integrity audit: verified reproducible imports, stable ID uniqueness, explicit country normalization policy (`normalizeCountry`).
- Auth & secrets audit: confirmed `DISCORD_CLIENT_SECRET` remains server-side only; origin headers and Discord OAuth response errors handled safely.
- Test suite expanded to 10 comprehensive tests: 10 passed, 0 failed.
- Client build (`vite build`) and server type-check (`tsc --noEmit`) verified clean.
- Local browser preview verified: Vite server runs on port 5173 with HTTP 200 OK.
- Platform note: Windows ARM64 environment lacks native `@cloudflare/workerd-windows-64` binaries for local `miniflare`/`wrangler dev`; Worker deployment or remote dev is required for live Workers runtime.

---

## Session History

| Date | Milestone | Result |
|---|---|---|
| 2026-10-14 | Phase 0: Research and documentation | ✅ Complete |
| 2026-10-14 | Phase 1 & Player Data Pipeline: Importer, Schema, Tests & App Foundation | ✅ Complete |
| 2026-10-14 | Phase 1 Verification & Correction Pass: Integrity, Auth, Limits & Tests | ✅ Complete & Verified (10/10 tests pass) |
| 2026-10-14 | BidXI Art Direction, Design System & Hybrid Archetype Asset Plan | ✅ Complete & Approved (docs/ART_DIRECTION.md, ADR-013) |
| 2026-10-14 | Full Art Direction & UI Implementation (Rajdhani, PlayerCard, AuctionStage, LobbyView, SquadPitch) | ✅ Complete & Verified (Vite build & 10/10 tests pass) |
| 2026-10-14 | WebP Asset Conversion (-98.4% size reduction) & Universal Responsive Viewport Overhaul | ✅ Complete & Verified (0 errors, 10/10 tests pass) |
| 2026-10-14 | 100% Zero-Scroll Viewport HUD Architecture (Fluid Height Scaling, Anchored Pedestal, Overflow-Free) | ✅ Complete & Verified (0 errors, 10/10 tests pass) |
| 2026-10-15 | Game Mode Home Lobby (WCC3/Sports Game Style: Create Room, Join Code, Practice Arena, Dossier & Rules) | ✅ Complete & Verified (0 warnings, Vite build clean) |
| 2026-10-15 | Universal Zero-Scroll Full-Viewport Fit for Home Lobby & All Views | ✅ Complete & Verified (overflow: hidden, 0 scrollbars) |
| 2026-10-15 | UI Simplification Pass: Plain English Terms (Removed Jargon & Clutter Across All Views) | ✅ Complete & Verified (0 errors, build clean) |
| 2026-10-15 | Phase 2: Real-time Multi-user Room Manager, WebSocket Client & Live Team Claiming | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Phase 3: Server-Authoritative Live Bidding Engine, Lot Progression, Purse & Overseas Caps | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Room Lifecycle & Auto-Reconnect: Clean Team Selection, Host Discard in Lobby, Auction Resilience & Auto-Join | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Host End Auction, REST Discord Squad DMs, Dynamic Roster Pitch & iOS/Android Mobile Overhaul | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Past Auction Rooms List Modal, Persistent Bidding History & Dynamic Back Navigation (← HOME) | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Mobile Home UI Redesign: Zero-Scroll Fill, De-cluttered Manager Profile & Touch Cards | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-15 | Mobile Card Equal Expansion: Removed max-height & space-between gaps so cards expand equally to fill 100% stage | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-10-16 | Background Music Architecture & In-Game Audio Settings: Seamless Loop, Dynamic Fade-Out on Auction, Home Settings Modal & Volume Controls | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-10-16 | Live Bidder Team Short Form & Badging: Broadcast Team Short Codes (CSK, MI, etc.) with Dynamic Dot, YOU Indicator, NO BIDS YET Placeholder & Protocol Fix | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-10-16 | Option A: 3D Tactile Button Depths, Arcade Active Press, Dynamic Bid-Pop & Outbid/Holding Animations | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-10-16 | Arcade Audio & Visual Climax: Click Sound System, Pedestal Removed, Code-Based SOLD Paddle Overlay & Container Query Proportional Scaling Across Mobile/PC | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-10-16 | Player Name 2-Line Dynamic Wrap (No Ellipsis) & High-Impact Franchise-Themed SOLD Stamp Overlay | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Docker Multi-Service System & Unified Dev Runner: Multi-stage Dockerfile, docker-compose.yml, VITE_BACKEND_URL proxy, concurrently pnpm dev & start-dev.ps1 runner | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-11-22 | All-in-One Cloudflare Tunnel Runner: scripts/dev-all.ts with automated TryCloudflare detection, Windows clipboard copy & Discord Developer Portal instructions | ✅ Complete & Verified (10/10 tests pass, build clean) |
| 2026-11-22 | Player Card Unified Proportional Scaling System: Removed hard pixel clamp floors; all overlay typography, badges, stats grid, and sold stamps scale as a single group via --c-unit (1cqi) | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Typography Research & System Upgrade: Replaced generic Inter/Rajdhani with bespoke Clash Display + Satoshi (Indian Type Foundry / Fontshare) and full token system | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Automated Practice Auction Engine: Built self-advancing 15s lot countdown, rival franchise AI bot bidding, SOLD/UNSOLD lot resolution, purse deduction & practice squad tracking | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Player Card 4:3 (Height:Width) Lock & Cardless Compact Telemetry Box: Locked aspect-ratio: 3/4 with dual-axis container constraints; built image-free rectangular telemetry box (Name, OVR, Role, Base Price, 4-stat grid, SOLD/UNSOLD status) for small dimension viewports + AUTO/CARD/BOX mode toggle | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Live Bids Franchise Display & Practice Mode Top-Bar Simplification: Enhanced Live Bids feed with explicit 'SOLD TO [TEAM]' franchise badges, full franchise names, and real-time active high bid tracking; replaced TEAMS/AUCTION/SQUAD top-bar tabs with a dedicated '🚪 LEAVE AUCTION' button in practice mode for instant return to Home | ✅ Complete & Verified (10/10 tests pass, Vite build clean) |
| 2026-11-22 | Fast Auction Blitz Mode & Official IPL Set Sequencing: Added 1-click Fast Auction format preset (5 Players, 2 Max OS, ₹60 Cr, 5s timer); divided 182 canonical players into official IPL sets (M1, M2, BAT1-2, AR1-2, WK1-2, FAST1-2, SPIN1-2, UBAT1-2, UAR1, UWK1, UFAST1-2, USPIN1, ACCEL) with subRole (BAT/WK/AR/FAST/SPIN) and cappedStatus (CAPPED/UNCAPPED); built sequential lot ordering with intra-set randomization; server auto-concludes when all teams fill target squads; updated Vite shared alias | ✅ Complete & Verified (11/11 tests pass, build clean across shared/server/client) |
| 2026-11-22 | Host Mid-Match Timer Adjustment, Democratic Lot Skip & Inter-Set Voting: Added mid-match timer adjustment by room host taking effect starting from the next lot (with HUD indicator); implemented democratic SKIP/PASS option button (instant UNSOLD if all pass without bids, instant SOLD if all counter-bidders pass while excluding highest bidder, reset on counter-bids); built 10s inter-set democratic voting window for remaining sets requiring strict majority (>50%) to reorder lots dynamically or gracefully fallback to IPL sequence | ✅ Complete & Verified (11/11 tests pass, build clean across shared/server/client) |
| 2026-11-22 | Fast Auction Config Initialization, Mid-Auction Restart Prevention & Dynamic HUD Limits: Transported initialConfig atomically inside JOIN_ROOM to eliminate config race condition; guarded START_AUCTION server-side against mid-auction resets; replaced START button in War Room with 'RETURN TO LIVE AUCTION (LOT #X)' when underway; restricted Fast Auction pool to 47 premier superstars (M1/M2/Round 1); bound HUD squad and overseas limits dynamically to room config | ✅ Complete & Verified (11/11 tests pass, build clean across shared/server/client) |
| 2026-11-22 | Host Auctioneer Controls Hub, Queueable Set Sequencing & Uncontested Instant Hammer: Added ⚙️ SETTINGS button beside TEAMS/AUCTION/SQUAD in top header for auction host; built HostSettingsModal (z-index: 10000) for timer adjustment (5s-30s) and next unstarted/unfinished set selection (excluding ongoing set); implemented uncontested instant hammer for solo testing; added top IPL Set Context Bar displaying set code, name, progress, and marquee all-role explanation | ✅ Complete & Verified (11/11 tests pass, build clean across shared/server/client) |
| 2026-11-22 | Role-Interleaved Fast Blitz Set Sequencing, Authoritative Set Progress & Solo Practice Set Controls: Implemented FAST_AUCTION_SET_ORDER in buildAuctionLotSequence to interleave sets across disciplines (M1 -> BAT1 -> AR1 -> WK1 -> FAST1 -> SPIN1 -> M2) in 2-lot windows, ensuring 5-player squads actively draft across all roles without premature M1 cutoff; added authoritative lotIndexInSet and totalLotsInSet in currentLot and upcomingSets in RoomState; updated Set Context Bar with dynamic role descriptions and UPCOMING NEXT pill; added ⏭️ NEXT SET button to solo practice mode | ✅ Complete & Verified (13/13 tests pass, clean build across shared/server/client) |
| 2026-12-16 | Consolidated 9-Set Auction Structure (ADR-024): Merged 1/2 tiers, Pace+Spin bowlers, and all 53 ACCEL players into 9 unified sets (`M`: 16, `BAT`: 31, `AR`: 40, `WK`: 8, `BOWL`: 35, `UBAT`: 15, `UAR`: 15, `UWK`: 3, `UBOWL`: 19) across `auctionSets.ts`, `import-ipl-players.ts`, `players.json`, client fallbacks/icons, server fallbacks, and tests | ✅ Complete & Verified |
| 2026-12-16 | Tournament Stage 2 & Stage 3 + Auction Upgrades (Full-Squad Auto-Skip, Upcoming Queue Box, Live Match Cockpit & Ball Reveal, Standings, Fixtures, Scorecards, Auto-Play Accept/Decline): Implemented Stage 2 live match cockpit with clock-synced `1100ms`/ball reveal (`revealEndsAt` offset), Stage 3 points table, fixtures/playoffs results + POTM, active match batting/bowling scorecards + over log, and mutual captain Auto-Play Accept/Decline prompt; plus auction full-squad auto-skip and `UPCOMING PLAYERS` queue modal | ✅ Complete & Verified (`pnpm build`, `build:node`, 47/47 shared tests, 36/36 server tests, `impeccable detect` clean) |
| 2026-12-16 | Tournament Frontend Stage 1 (Start Gate, Eligibility Warnings & XI Builder): Added `11 Players (Min XI)` create-room preset, mid-auction `TEAM_XI_WARNING` banners, Auction Concluded eligibility breakdown + Host `START TOURNAMENT` button, full client WS routing for tournament events, and mobile-first `TournamentStage` XI/batting-order selector using shared `validateMatchXI`/`buildOptimalLegalXI`, same-device draft persistence, strict server-confirmed `xiSubmitted` lock state, clock-synced 60s countdown, and pause/resume controls | ✅ Complete & Verified (`pnpm build` clean, 10/10 shared test suites pass, `impeccable detect` clean on new Stage 1 CSS/UI) |
| 2026-12-17 | Phase 2 Tournament Broadcast UI Overhaul (`TournamentStage.tsx` + `packages/client/src/components/tournament/*`): Built Score-Card-Priority TV broadcast Score Bug + Crease/Bowler cards (`4`/`6`/`W` stingers, `Last Over` bowler fallback, live ball feed & desktop over summary), Batting Shot Joystick Controller (`L`/`D`/`S`/`B` keyboard + touch controls), Bowler Dropdown (role/style, overs quota left, `Xw-Yr`, ratings & disabled reasons) + Field Formation Radar (`A`/`B`/`C`), original geometric `TeamCrest` shields, Toss/Innings Break/Result graphics, scrollable full Scorecard/Standings/Fixtures views, single `46px` mobile-first header, pinned `44px` lock footer, and full `360×740` + `1440×900` test-match screenshot suite (`.impeccable/review/`) | ✅ Complete & Verified (`pnpm -r build` clean across shared/server/client, 49/49 shared tests + 38/38 server tests pass, `impeccable detect` 0 findings, desktop & mobile screenshots inspected) |
| 2026-12-17 | Post-v1 Fixes: Added democratic `UNSOLD_VOTING_STATE` re-entry auction when sets finish with underfilled squads (< `maxSquadSize`), interactive server-authoritative `TOSS` stage (`MATCH_TOSS_READY` / `SUBMIT_TOSS_DECISION` BAT or BOWL with pitch/dew preview & auto-timeout fallback), and persistent completed fixture `scorecard` snapshots + client match pinning so finishing a match keeps the user on Result + Full Scorecard instead of switching to spectating another parallel match | ✅ Complete & Verified (`pnpm -r build` + `build:node` clean, 9/9 shared non-sim suites / 37 tests pass, 39/39 server tests pass, `impeccable detect` 0 findings, mobile & desktop toss/scorecard UI verified) |
| 2026-12-17 | Match-End Scorecard First + Fixtures Per-Match Scorecard + Table `TEAMS` / `PLAYERS` Leaderboards + Mid-Match Auto Match Request: Added persistent Fixtures `SCORECARD` view button + post-match Scorecard-first presentation with situational `✕` close button; added `TEAMS` / `PLAYERS` switcher inside `StandingsScrollView` featuring **Orange Cap (Top 10 Run Scorers)** and **Purple Cap (Top 10 Wicket Takers)** leaderboards computed via `computeTournamentCapLeaderboards`; enhanced Auto Match Request (`AUTO`/`WAIT` mobile + desktop header pill, waiting/cancel bar for requester, agree & simulate/decline bar for opponent, server mid-match continuation honoring locked turn inputs and transitioning directly to final Result + Scorecard) | ✅ Complete & Verified (`pnpm -r build` + `build:node` clean, `@ipl-mock-auction/shared` tests + 39/39 `@ipl-mock-auction/server` tests pass, `impeccable detect` 0 findings, interactive `360×740` mobile & `1440×900` desktop checks pass) |
| 2026-12-17 | Host Trigger Unsold Re-Entry (`TRIGGER_UNSOLD_VOTING`) + `ADVANCE_LOT` & Rankings Unsold Controls: Added `RE-RUN UNSOLD (N)` button on Final Franchise Rankings (before tournament starts) and `VOTE UNSOLD (N)` in the Host End Auction modal, fixed `ADVANCE_LOT` on the final lot so it never bypasses `startUnsoldVoting`, extended default unsold voting duration to `30s`, and cleanly handled `COMPLETED` -> `AUCTION` state reopen in `roomEvents.ts` and `AuctionStage.tsx` | ✅ Complete & Verified (`pnpm -r build` + `build:node` clean, `@ipl-mock-auction/shared` + `@ipl-mock-auction/server` suites pass, `impeccable detect` 0 findings) |
| 2026-12-17 | Fix Live Toss & Unsold Event Dispatch + Realistic Bowler Tiering (`roomClient.ts` & `engine.ts`): Added missing `MATCH_TOSS_READY` and `UNSOLD_VOTING_STATE` cases in `roomClient.ts` `handleServerMessage` so both interactive toss after XI selection and live unsold re-entry voting arrive cleanly over WebSocket; updated `getEligibleBowlersForInnings` and `autoSelectBowler` to prioritize specialist `BOWLER`s & `ALL_ROUNDER`s first (preventing consecutive-over quota deadlocks that forced pure batters to bowl, falling back to non-WK `BATTER`s only when specialist quotas exhaust, and `WICKET_KEEPER`s dead last) plus realistic boundary/wicket punishment for `!canBowl` emergency batters | ✅ Complete & Verified (`pnpm -r build` + `build:node` clean, 10/10 `@ipl-mock-auction/shared` suites incl. 2,500-match calibration & new bowler-tiering/realism tests pass, 39/39 `@ipl-mock-auction/server` tests pass) |
| 2026-12-17 | Toss Decision Polish & Reliability (`TournamentMatchRunner.ts`, `TournamentStage.tsx`, `BroadcastGraphics.tsx`, `TournamentUI.module.css`): Increased TOSS decision window from `15s` to `30s`, sent explicit `TOSS_ALREADY_DECIDED` error if a click races timeout, fixed `.stageOneView` vertical clipping (`overflow-y: auto` + safe centering so `LOCK TOSS` is never clipped in short mobile/Discord frames), added auto-focus to `MATCH` tab on `TOSS` start, added `LOCKING TOSS…` feedback, and verified `BOWL` choice + `NOT_TOSS_WINNER` rejection over real WS | ✅ Complete & Verified (`pnpm -r build` + `build:node` clean, 10/10 `@ipl-mock-auction/shared` + 39/39 `@ipl-mock-auction/server` pass, `impeccable detect` 0 findings, `360×560` compact mobile check pass) |











