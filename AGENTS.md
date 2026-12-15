# AGENTS.md — IPL Mock Auction

This file contains instructions for any AI coding agent resuming work on this project.

## Before You Write Any Code

1. Read `PROJECT_SPEC.md` — canonical product specification and gameplay rules.
2. Read `docs/ARCHITECTURE.md` — system architecture, auth flow, room lifecycle, storage model.
3. Read `docs/BUILD_PLAN.md` — phased implementation plan with milestones and acceptance criteria.
4. Read `docs/TECHNICAL_NOTES.md` — Discord SDK patterns, Cloudflare limits, verified setup instructions.
5. Read `docs/DECISIONS.md` — Architecture Decision Records. Do **not** reverse a logged decision without explicit approval.
6. Read `docs/DEVELOPMENT_LOG.md` — current implementation status, known issues, next tasks.

## During Development

- Inspect existing files **before** modifying them.
- Update `docs/DEVELOPMENT_LOG.md` after every meaningful milestone.
- Record any new architectural decision in `docs/DECISIONS.md`.
- Update `docs/TECHNICAL_NOTES.md` when you learn something important about the SDK or infrastructure.
- Run and report **actual** test and build results. Never mark a feature complete without verification.
- Do not implement Phase 5+ features while earlier phases are incomplete.
- Never expose `DISCORD_CLIENT_SECRET` or any secret in frontend code or version control.

## Core Rules

- The server is always the authoritative source of truth for game state.
- Never trust client-submitted bids, purse balances, player ownership, or timer values.
- This is a Discord Activity (embedded iframe), not a regular website — use the Embedded App SDK correctly.
- A Discord bot is optional and separate from the Activity frontend.
- Keep game logic deterministic and testable. Generate randomness on the server.

## Project Summary

**IPL Mock Auction** is a multiplayer Discord Activity where players manage IPL cricket franchises through an automated auction. Future phases add tactical over-by-over cricket matches.

Stack: React + TypeScript + Vite (frontend) · Cloudflare Workers + Durable Objects (backend) · Discord Embedded App SDK.
