# Deploying BidXI (Vercel Frontend + Render Free Backend + Discord Activity)

This repository is structured as a `pnpm` monorepo with three packages:

- `packages/shared` — Shared TypeScript types, canonical player dataset, and auction sequence logic
- `packages/client` — React + Vite SPA (`packages/client/dist`) for both the public website and the Discord Activity iframe
- `packages/server` — Node.js HTTP + WebSocket server (`src/dev-server.ts` compiled to `dist-node/dev-server.js`)

---

## 1. Deploy Backend on Render (Free Plan)

You can deploy directly using the included [`render.yaml`](./render.yaml) Blueprint or manually as a **Web Service**:

- **Root Directory:** *(leave blank — repo root)*
- **Runtime:** `Node`
- **Plan:** `Free`
- **Build Command:**
  ```bash
  corepack enable && pnpm install --frozen-lockfile && pnpm --filter @ipl-mock-auction/shared build && pnpm --filter @ipl-mock-auction/server build:node
  ```
- **Start Command:**
  ```bash
  pnpm --filter @ipl-mock-auction/server start
  ```
- **Health Check Path:** `/api/health`
- **Environment Variables:**
  - `NODE_ENV` = `production`
  - `DISCORD_CLIENT_ID` = *your Discord App Client ID*
  - `DISCORD_CLIENT_SECRET` = *your Discord App Client Secret*
  - `DISCORD_BOT_TOKEN` = *(optional, for post-auction squad summary DMs)*

Once deployed, copy your Render service URL (for example `https://bidxi-server.onrender.com`).

> **Free Plan Notes:**
> 1. Render Free services sleep after ~15 minutes of inactivity and take ~30–50s to cold-start on the first request.
> 2. Active rooms live in memory (`MemoryRoom`), so keep the backend scaled to **1 instance**. If the free instance restarts/sleeps, active rooms reset.

---

## 2. Deploy Frontend on Vercel

Import the GitHub repo into Vercel (configured automatically by [`vercel.json`](./vercel.json)):

- **Root Directory:** *(leave blank — repo root)*
- **Framework Preset:** `Vite` (handled by `vercel.json`)
- **Environment Variables on Vercel:**
  - `VITE_DISCORD_CLIENT_ID` = *your Discord App Client ID*
  - `VITE_API_URL` = *your Render URL, e.g. `https://bidxi-server.onrender.com`* (required so regular website visitors connect WebSockets directly to Render, because Vercel rewrites do not proxy `wss://` sockets)

*(Optional: If Render gives your backend a URL other than `bidxi-server.onrender.com`, update the `/api/(.*)` destination in `vercel.json` to match.)*

---

## 3. Connect Discord Developer Portal (Activity + Website Simultaneously)

1. Open **Discord Developer Portal -> Your App -> Activities -> URL Mappings**.
2. Add **two** path mappings so both the static app and live WebSockets stay under Discord's CSP:
   - Prefix `/` -> `<your-app>.vercel.app` *(without `https://`)*
   - Prefix `/api` -> `<your-render-app>.onrender.com` *(without `https://`)*
3. Share `https://<your-app>.vercel.app` as your **website** and launch the **Activity** in any Discord voice channel — both use the exact same Render backend and room codes.
