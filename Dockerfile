FROM node:20-alpine AS base

# Enable pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# Copy root workspace configurations
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./

# Copy package configurations
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
COPY packages/client/package.json ./packages/client/

# Install all workspace dependencies
RUN pnpm install --frozen-lockfile

# Copy full source trees
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/client ./packages/client

# Build shared package types
RUN pnpm --filter @ipl-mock-auction/shared build

# --- Stage 1: Backend Server ---
FROM base AS server
ENV NODE_ENV=development
EXPOSE 8787
CMD ["pnpm", "--filter", "@ipl-mock-auction/server", "dev:local"]

# --- Stage 2: Frontend Client (Vite) ---
FROM base AS client
ENV NODE_ENV=development
EXPOSE 5173
CMD ["pnpm", "--filter", "@ipl-mock-auction/client", "dev", "--host", "0.0.0.0"]

# --- Stage 3: Unified Runner (Runs both Server & Client) ---
FROM base AS all
ENV NODE_ENV=development
EXPOSE 5173 8787
CMD ["pnpm", "dev"]
