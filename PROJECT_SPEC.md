# PROJECT_SPEC.md — IPL Mock Auction

> **This is the canonical source of truth for the product. Do not change gameplay rules, MVP scope, or core architectural constraints without explicit user approval. Record any approved change in `docs/DECISIONS.md`.**

---

## 1. Project Vision

**IPL Mock Auction** is a multiplayer Discord Activity — an in-Discord embedded web app — where groups of 2–10 friends simulate an IPL cricket franchise auction. Every participant is a franchise owner who competes to build the strongest squad by bidding on real IPL players through an automated, server-controlled auction engine.

In a future phase, saved franchises will play tactical over-by-over cricket matches directly within Discord.

### Goals

1. Provide a smooth, Discord-native multiplayer experience.
2. Run a fair, synchronized, cheat-resistant automated player auction.
3. Let every participant independently manage a franchise.
4. Persist completed squads beyond the lifetime of a single Discord session.
5. Enable future cricket matches between saved franchises.
6. Keep hosting cost at ₹0/month for the initial MVP.
7. Maintain a clean, extensible architecture that does not require a full rewrite to grow.

### Target Users

- Friend groups playing together in Discord voice/text channels.
- Small multiplayer rooms of 2–10 participants.
- Initial audience: college students and friend communities in India.

### Non-Goals (MVP)

- No live cricket match simulation in the MVP (Phase 1–4).
- No tournament brackets or standings in the MVP.
- No mobile-specific native integrations beyond what the Discord client provides.
- No paid or third-party authentication beyond Discord OAuth2.
- No public leaderboards or cross-room statistics in the MVP.

---

## 2. User Stories

### Lobby

- As a player, I can launch the IPL Mock Auction Activity from a Discord channel.
- As a room creator, I can create a new auction room and configure game settings.
- As a player, I can join an existing room using a room code or invite.
- As a player, I can see who else is in the lobby and their connection status.
- As a player, I can choose a franchise name/identity before the auction starts.
- As a room creator, I can start the auction once all players are ready.

### Auction

- As a player, I can see each player's card (name, role, base price, ratings, stats) when they come up for auction.
- As a player, I can place a bid within the bidding window.
- As a player, I am prevented from bidding more than my remaining purse.
- As a player, I receive clear feedback when my bid is accepted or rejected.
- As a player, I can see the current highest bid and bidder in real-time.
- As a player, I can see the countdown timer for each lot.
- As a player, I am prevented from bidding on a player once I've reached my squad limits.
- As a player, I can see unsold players marked clearly.
- As all players, we see identical auction outcomes simultaneously.

### Squad Management

- As a player, I can view my complete squad after the auction.
- As a player, I can see my remaining purse and total spending.
- As a player, I can filter my squad by player role (batter, bowler, all-rounder, WK).
- As a player, I can select a playing XI and configure batting order.
- As a player, my squad persists after the Discord session ends.

### Future Match (Phase 5)

- As a batting team, I can choose a strategy (Loft/Slog/Rotate/Defend) for each over.
- As a bowling team, I can choose a strategy (Attacking/Balanced/Defensive) for each over.
- As a player, I see ball-by-ball commentary and a live scorecard.
- As a player, match results are saved and viewable later.

---

## 3. Phase A — Lobby and Room Creation

### Requirements

- Players launch the Activity from Discord (voice or text channel context).
- Room creator can create a room and receive a shareable room code.
- Other players join by entering the room code.
- Room supports 2–10 participants.
- Lobby displays: participant list, franchise names, connection status (online/disconnected/reconnecting).
- Room creator can configure pre-auction settings (see Phase B).
- Room creator can start the auction when ≥ 2 players are ready.
- Disconnected players who reconnect before the auction starts retain their slot.
- Rooms that have started cannot accept new players (unless future spectator mode is added).
- Room creator does not manually control the auction or decide outcomes.

### Acceptance Criteria

- [ ] Multiple Discord users can join the same room simultaneously.
- [ ] All clients see consistent participant updates within 2 seconds.
- [ ] Invalid room codes are rejected with a clear error.
- [ ] A disconnect and reconnect before auction start does not lose the player's slot.

---

## 4. Phase B — Auction Configuration

### Configurable Settings

| Setting | Default | Notes |
|---|---|---|
| Starting purse per franchise | ₹100 Cr | Must be positive integer |
| Bidding timer | 20 seconds | 10–60 seconds range |
| Player pool size | 100 players | From static pool |
| Minimum squad size | 15 | |
| Maximum squad size | 25 | |
| Minimum bid increment | ₹50 Lakh | |
| Base bid (minimum first bid) | Player's listed base price | |
| Overseas player limit | 4 per XI | Optional rule |
| Right to Match (RTM) cards | Off | Optional future rule |

### Validation Rules

- All configuration is validated server-side before the auction begins.
- Invalid configuration must not reach the auction engine.
- Configuration is locked once the auction starts.

---

## 5. Phase C — Automated Multiplayer Auction

### Core Auction Workflow

1. Server selects the next eligible player from the pool (randomized draw order).
2. Server broadcasts player card: name, role, base price, ratings, key stats.
3. Auction window opens. All eligible franchises may submit bids.
4. Server validates each bid (affordability, squad eligibility, increment rule).
5. Server tracks highest valid bid and current bidder.
6. Server resets countdown on each valid new bid.
7. When timer expires with no new valid bid, the current highest bidder wins.
8. Server awards the player: deducts purse, adds to franchise squad, marks player as sold.
9. If no valid bid was placed, player is marked unsold.
10. Auction continues until the pool is exhausted or the configured stopping condition is met.
11. Server broadcasts final auction summary.

### Critical Rules (Non-Negotiable)

- **The server is the authoritative source of truth for all auction state.**
- Never trust client-submitted purse balances, winning bids, player ownership, or timer values.
- Simultaneous bids are serialized server-side; only one bid wins per increment.
- Bid validation:
  - Bid must be ≥ current highest bid + minimum increment.
  - Bidder must have sufficient remaining purse.
  - Bidder must not already own this player.
  - Bidder must have squad capacity remaining.
  - Bidder must retain enough purse to fill mandatory remaining squad slots (if squad minimum rule applies).
- Each player can be sold only once (duplicate prevention enforced server-side).
- Auction state is recoverable from unexpected disconnects (best-effort for MVP).
- All auction transactions are logged for auditability.

### Player Attributes

Each player has:

| Attribute | Type |
|---|---|
| Stable unique ID | string |
| Full name | string |
| Role | Batter / Bowler / All-Rounder / Wicket-Keeper |
| Batting style | Right-hand / Left-hand |
| Bowling style | Right-arm Fast / Left-arm Fast / Right-arm Spin / Left-arm Spin / etc. |
| Base price | integer (₹ Lakhs) |
| Batting rating | integer 0–100 |
| Bowling rating | integer 0–100 |
| Fielding rating | integer 0–100 |
| Overseas? | boolean |
| IPL franchise history | string[] |

---

## 6. Phase D — Squad Management

### Requirements

- View full squad roster with all player attributes.
- View remaining purse and total spending.
- Filter players by role.
- Review auction log (purchase prices, unsold players).
- Select a playing XI (11 players from squad).
- Configure batting order (1–11).
- Designate wicketkeeper(s).
- Configure bowling rotation (optional).
- Validate squad eligibility before a match (overseas limit, minimum role counts).
- Save squads persistently, independent of the auction room's lifetime.

### Persistence Contract

- Squads must survive:
  - Closure of the original Activity window.
  - Discord session expiry.
  - Durable Object eviction (squads are in permanent storage, not just DO RAM).
- Each squad is associated with a stable franchise ID and a stable Discord user ID.
- Squad records include: franchiseId, ownerId (Discord user ID), auctionId, players[], purseRemaining, playingXI, battingOrder, createdAt, lastUpdatedAt.

---

## 7. Phase E — Tactical Cricket Matches (Future Phase)

> **⚠ Do not implement in MVP. Design all data models and interfaces to accommodate this cleanly.**

### Match Format

Tactical over-based cricket. Neither player controls individual deliveries — they choose strategy per over.

### Batting Team Tactics (choose one per over)

| Tactic | Description | Risk |
|---|---|---|
| **Loft** | Prioritize aerial shots, boundary potential | Medium — higher dismissal risk than Rotate |
| **Slog** | Maximum aggressive power hitting | High — highest dismissal risk |
| **Rotate** | Prioritize singles, doubles, strike rotation | Low — minimize risky shots |
| **Defend** | Protect wickets, play conservatively | Very low — accept low run rate to save wickets |

### Bowling Team Tactics (choose one per over)

| Tactic | Description |
|---|---|
| **Attacking** | Pursue wickets, accept higher scoring risk |
| **Balanced** | Balance wicket-taking and run prevention |
| **Defensive** | Restrict scoring, apply pressure, accept low wicket probability |

### Over Simulation Flow

1. Both sides privately submit their tactic.
2. Server locks both selections.
3. Both tactics are revealed simultaneously.
4. Server simulates six legal deliveries (including extras handling: wides, no-balls, byes, leg-byes).
5. Engine determines: runs per ball, boundaries, dismissals (type, fielder), strike changes, required replacements.
6. Ball-by-ball commentary and score updates are broadcast.
7. End of over: both sides see over summary, then select next over's tactic.
8. Repeat until innings or match ends.

### Match Engine Requirements

The simulation must consider:

- Batter attributes (batting rating, style, current form within innings).
- Bowler attributes (bowling rating, type, economy).
- Batting vs. bowling tactic matchup (strategy matrix).
- Player-role suitability (e.g., tail-enders batting).
- Controlled randomness seeded server-side (not client-side).
- Pitch or match conditions (future consideration).
- Legal delivery count per over (exclude wides and no-balls from over count).
- Strike rotation after each delivery.
- Wicket types: bowled, caught, lbw, run out, stumped, etc.
- Innings transition: target calculation, required run rate.
- Match-ending conditions: all out, target reached, overs exhausted.
- Outcomes must be plausible: player ratings and tactics must meaningfully influence results.

### Future Match Features (Phase 6+)

- Playing XI validation before match.
- Full innings scorecards and bowling figures.
- Head-to-head matches between any two saved franchises.
- Saved match history and franchise records.
- Tournament tables, scheduling, and playoff progression.
- Spectator mode.

---

## 8. Constraints and Immutable Decisions

These decisions require explicit user approval to change:

1. The game must run as a genuine **Discord Activity** (embedded iframe with Embedded App SDK).
2. The server must be the **authoritative source of truth** for all game state. No client-side trust.
3. The initial hosting budget is **₹0/month**.
4. The stack is **React + TypeScript + Vite** (frontend) + **Cloudflare Workers + Durable Objects** (backend).
5. A Discord bot is **optional and separate** — the Activity does not depend on a bot for core gameplay.
6. Squads must be **persistently stored** and survive beyond the session/room.
7. The future cricket match phase (Phase 5) must remain in the design — do not remove it.
8. All game randomness (match simulation) is **generated server-side**.

---

## 9. MVP Definition

**MVP = Phases 0 through 4 (inclusive):**

- Phase 0: Research, documentation, and plan. ✅ (in progress)
- Phase 1: Discord Activity foundation — app launches in Discord.
- Phase 2: Lobby and room infrastructure — 2–10 players can join a room.
- Phase 3: Automated auction engine — full auction works with server authority.
- Phase 4: Squad persistence — completed teams survive beyond the session.

**Not in MVP:**
- Cricket match simulation (Phase 5).
- Match history and tournaments (Phase 6).
- Production deployment with custom domain (Phase 7).
